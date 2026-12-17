// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Molecule } from "openchemlib";
import {
  applyPatches,
  moleculeToMolfileV2000,
  type ChemDraftDocument,
  type ElectronMarkObject,
  type GraphicObject,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { phase4Timestamp } from "@chemdraft/document-workflow-core";
import * as workflow from "./documentWorkflow";
import { buildDocumentSessionEnvelope, createDocumentSessionSource } from "./documentSession";
import { setNativePromptProvider } from "./nativePrompt";
import { dropMark, dropMolecule, electronMarkDropFixture } from "./testSupport/electronMarkDropFixture";
import {
  HELD_GESTURE_UNDO_STATUS,
  mountSessionHost,
  sessionDriver,
  type SessionHost,
  type SessionPlatform
} from "./testSupport/sessionDrivers";

const native = vi.hoisted(() => ({ desktop: false, session: undefined as unknown }));
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
vi.mock("./window-manager", async original => ({
  ...await original<typeof import("./window-manager")>(),
  isDesktopRuntime: () => native.desktop,
  loadDocumentSession: async () => native.session,
  saveDocumentSession: async () => {},
  loadToolsetLayoutState: async () => undefined,
  listToolsetWindowStates: async () => [],
  setToolbarsMenu: async () => {}
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SIGN_CENTER = { x: 272, y: 208 };

type LegacyOptions = { graphic?: "line" | "arrow" | "rectangle"; selection?: "molecule" | "graphic" | "none"; smallPage?: boolean };

function legacyFile(options: LegacyOptions = {}) {
  const fixture = electronMarkDropFixture({ kind: "charge", charge: 1 });
  const plus = dropMark(fixture.document);
  const detached = workflow.normalizeCommittedDocument(
    workflow.moveDocumentObject(fixture.document, plus.id, { x: 560, y: 110 })
  );
  const molecule = dropMolecule(detached);
  const withGraphic = options.graphic
    ? workflow.insertNativeArtGraphicObject(detached, options.graphic === "arrow" ? { x: 250, y: 240 } : { x: 440, y: 390 },
      options.graphic === "arrow" ? "tool.art.reactionArrow" : options.graphic === "rectangle" ? "tool.art.rect" : "tool.art.line")
    : detached;
  const sized = options.smallPage
    ? workflow.setDocumentCustomPageSize(withGraphic, { width: 420, height: 340, unit: "css-px" })
    : withGraphic;
  const graphic = sized.pages[0]!.objects.find(object => object.type === "graphic");
  const sign = dropMark(sized);
  const selectedId = options.selection === "none" ? undefined : options.selection === "graphic" ? graphic?.id : molecule.id;
  const changes: Partial<ElectronMarkObject> = {
    x: SIGN_CENTER.x - sign.width / 2,
    y: SIGN_CENTER.y - sign.height / 2,
    anchor: { kind: "point", point: SIGN_CENTER },
    atomAssociation: undefined
  };
  const document = applyPatches(sized, [
    { op: "updateObject", objectId: plus.id, changes },
    { op: "setSelection", pageId: sized.pages[0]!.id, objectIds: selectedId ? [selectedId] : [] }
  ], { now: phase4Timestamp });
  return {
    document,
    moleculeId: molecule.id,
    oxygenId: fixture.carbonylOxygen.id,
    contents: workflow.createNativeSavePayload(document).contents
  };
}

type LegacyFile = ReturnType<typeof legacyFile>;

function molecule(document: ChemDraftDocument, id: string): MoleculeObject {
  const found = document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule" && object.id === id);
  if (!found) throw new Error(`Missing molecule ${id}`);
  return found;
}

function canonicalSmiles(object: MoleculeObject): string {
  const molfile = moleculeToMolfileV2000(object, { kekuleBondOrders: new Map() }).contents;
  return Molecule.fromMolfile(molfile).toIsomericSmiles();
}

function chemistry(document: ChemDraftDocument, file: LegacyFile) {
  const object = molecule(document, file.moleculeId);
  return {
    formalCharges: Object.fromEntries(object.atoms.map(atom => [atom.id, atom.formalCharge])),
    canonicalSmiles: canonicalSmiles(object)
  };
}

async function baseline(host: SessionHost, file: LegacyFile) {
  const stacks = await host.historyStacks();
  return {
    document: host.document(),
    chemistry: chemistry(host.document(), file),
    canUndo: host.canUndo(),
    canRedo: host.canRedo(),
    dirty: host.dirty(),
    stacks
  };
}

type Baseline = Awaited<ReturnType<typeof baseline>>;

function expectCurrentChemistryAndHistory(host: SessionHost, file: LegacyFile, before: Baseline) {
  expect(chemistry(host.document(), file)).toEqual(before.chemistry);
  expect({ canUndo: host.canUndo(), canRedo: host.canRedo(), dirty: host.dirty() }).toEqual({
    canUndo: before.canUndo, canRedo: before.canRedo, dirty: before.dirty
  });
}

async function expectHistoryAndChemistryUnchanged(host: SessionHost, file: LegacyFile, before: Baseline) {
  expectCurrentChemistryAndHistory(host, file, before);
  expect(await host.historyStacks({ past: before.stacks.past.length, future: before.stacks.future.length }))
    .toEqual(before.stacks);
  expectCurrentChemistryAndHistory(host, file, before);
}

async function expectCancelUnchanged(host: SessionHost, file: LegacyFile, before: Baseline) {
  expect(host.document()).toBe(before.document);
  await expectHistoryAndChemistryUnchanged(host, file, before);
  expect(host.document()).toBe(before.document);
}

async function expectSelectionGestureUnchanged(host: SessionHost, file: LegacyFile, before: Baseline) {
  expect(workflow.documentContentMatchesExceptSelection(before.document, host.document())).toBe(true);
  await expectHistoryAndChemistryUnchanged(host, file, before);
  expect(workflow.documentContentMatchesExceptSelection(before.document, host.document())).toBe(true);
}

async function waitUntil(condition: () => boolean, label: string) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) return;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function filePath(platform: SessionPlatform, displayName: string) {
  return platform === "windows" ? `C:\\Users\\tester\\${displayName}` : `/Users/tester/${displayName}`;
}

async function openFile(host: SessionHost, platform: SessionPlatform, file: LegacyFile, displayName: string) {
  const path = filePath(platform, displayName);
  const params = new URLSearchParams({ openDocumentText: file.contents, path, displayName });
  window.history.replaceState(null, "", `/?agentBridge=1#${params.toString()}`);
  await act(async () => { window.dispatchEvent(new HashChangeEvent("hashchange")); });
  await waitUntil(() => host.snapshot().file.path === path
    && host.document().pages[0]!.objects.some(object => object.id === file.moleculeId), `open ${displayName}`);
}

async function withOpenedFile<T>(
  platform: SessionPlatform,
  options: LegacyOptions,
  body: (host: SessionHost, file: LegacyFile) => Promise<T>
): Promise<T> {
  native.desktop = false;
  native.session = undefined;
  const file = legacyFile(options);
  const host = await mountSessionHost({
    document: workflow.createPhase4Document("Start"), platform, nativePalette: false
  });
  try {
    await openFile(host, platform, file, `legacy-${platform}.chemdraft`);
    return await body(host, file);
  } finally {
    await host.dispose();
  }
}

async function commitTextNote(host: SessionHost) {
  const editor = () => host.container.querySelector<HTMLTextAreaElement>(".text-object-editor");
  await host.command("tool.text");
  await host.pointer(host.page(), "pointerdown", { x: 60, y: 60 }, 31);
  await host.pointerToOwner("pointerup", { x: 60, y: 60 }, 31);
  await waitUntil(() => editor() !== null, "the text editor");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor()!, "note");
    editor()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await host.key("Escape", { code: "Escape" });
  await waitUntil(() => editor() === null
    && host.document().pages[0]!.objects.some(object => object.type === "text" && object.text === "note"),
  "the text commit");
}

function graphic(document: ChemDraftDocument): GraphicObject {
  const found = document.pages[0]!.objects.find((object): object is GraphicObject => object.type === "graphic");
  if (!found) throw new Error("Missing graphic");
  return found;
}

async function beginRectangleResizeWithRefusedSelectAll(host: SessionHost) {
  host.separatePresses();
  const object = graphic(host.document());
  const handle = host.container.querySelector<HTMLElement>('[data-object-resize-corner="bottom-right"]');
  expect(handle).not.toBeNull();
  const start = { x: object.x + object.width, y: object.y + object.height };
  const middle = { x: start.x + 40, y: start.y + 25 };
  const end = { x: start.x + 80, y: start.y + 50 };
  const pointerId = 71;
  await host.pointer(handle!, "pointerdown", start, pointerId);
  expect(host.captures.owner(pointerId)).toBeDefined();
  // Owner decision 2: Select All while the resize is held is refused and changes nothing, neither the
  // selection nor the document.
  const held = host.document();
  const heldSelection = [...held.selection.objectIds];
  expect(heldSelection).toEqual([object.id]);
  expect(host.status()).not.toBe(HELD_GESTURE_UNDO_STATUS);
  await host.command("edit.selectAll");
  expect(host.status()).toBe(HELD_GESTURE_UNDO_STATUS);
  expect(host.document()).toBe(held);
  expect(host.document().selection.objectIds).toEqual(heldSelection);
  await host.pointerToOwner("pointermove", middle, pointerId);
  await host.flushFrames();
  await host.pointerToOwner("pointermove", end, pointerId);
  await host.flushFrames();
  return { pointerId, end };
}

async function pressAndRelease(host: SessionHost, target: EventTarget, point: { x: number; y: number }, pointerId: number,
  before: Baseline, file: LegacyFile) {
  host.separatePresses();
  await host.pointer(target, "pointerdown", point, pointerId);
  expectCurrentChemistryAndHistory(host, file, before);
  await host.pointerToOwner("pointerup", point, pointerId);
}

describe.each(["macos", "windows"] as const)("cancel-normalizes-legacy-charge-marks (%s)", platform => {
  afterEach(() => {
    native.desktop = false;
    native.session = undefined;
  });

  it("undo back to the opened file, then drag and cancel, keeps the opened chemistry and history", async () => {
    await withOpenedFile(platform, {}, async (host, file) => {
      const opened = chemistry(host.document(), file);
      await commitTextNote(host);
      expect(host.canUndo()).toBe(true);
      await host.command("edit.undo");
      expect(chemistry(host.document(), file)).toEqual(opened);
      expect(host.canUndo()).toBe(false);
      expect(host.canRedo()).toBe(true);

      const before = await baseline(host, file);
      const gesture = await sessionDriver("object-drag-molecule").begin(host);
      expect(gesture.ownerAtStart).toBeDefined();
      await gesture.cancel();
      await expectCancelUnchanged(host, file, before);
    });
  });

  it("a restored session tab keeps its chemistry, Undo stack and dirty flag when a drag is canceled", async () => {
    const file = legacyFile();
    const displayName = `restored-${platform}.chemdraft`;
    native.desktop = true;
    native.session = buildDocumentSessionEnvelope(createDocumentSessionSource(file.document), {
      path: filePath(platform, displayName), dirty: false
    }, displayName, false);
    const host = await mountSessionHost({
      document: workflow.createPhase4Document("Start"), platform, nativePalette: false
    });
    try {
      await waitUntil(() => host.document().pages[0]!.objects.some(object => object.id === file.moleculeId),
        "the restored session tab");
      const before = await baseline(host, file);
      expect(before.dirty).toBe(false);
      const gesture = await sessionDriver("object-drag-molecule").begin(host);
      expect(gesture.ownerAtStart).toBeDefined();
      await gesture.cancel();
      await expectCancelUnchanged(host, file, before);
    } finally {
      await host.dispose();
    }
  });

  // The drag above leaves the present document in place. A resize or part drag replaces it during the
  // preview, so a cancel must reinstall the restored tab's own opened snapshot.
  it.each(["resize-molecule", "part-drag"] as const)(
    "a restored session tab keeps its chemistry, Undo stack and dirty flag when a %s that replaces the document is canceled with Escape",
    async driverId => {
      const file = legacyFile();
      const displayName = `restored-${driverId}-${platform}.chemdraft`;
      native.desktop = true;
      native.session = buildDocumentSessionEnvelope(createDocumentSessionSource(file.document), {
        path: filePath(platform, displayName), dirty: false
      }, displayName, false);
      const host = await mountSessionHost({
        document: workflow.createPhase4Document("Start"), platform, nativePalette: false
      });
      try {
        await waitUntil(() => host.document().pages[0]!.objects.some(object => object.id === file.moleculeId),
          "the restored session tab");
        const driver = sessionDriver(driverId);
        await driver.prepare?.(host);
        const before = await baseline(host, file);
        expect(before.dirty).toBe(false);
        expect(before.chemistry.formalCharges[file.oxygenId]).toBe(0);
        const gesture = await driver.begin(host);
        expect(gesture.ownerAtStart).toBeDefined();
        expect(host.document()).not.toBe(before.document);
        await host.key("Escape", { code: "Escape" });
        await host.flushFrames();
        expect(host.captures.owner(gesture.pointerId)).toBeUndefined();
        expect(chemistry(host.document(), file).formalCharges[file.oxygenId]).toBe(0);
        await expectCancelUnchanged(host, file, before);
      } finally {
        await host.dispose();
      }
    }
  );

  it.each(["resize-molecule", "part-drag", "path-edit"] as const)(
    "%s cancellation keeps the older file's charges, canonical SMILES and history",
    async driverId => {
      await withOpenedFile(platform, driverId === "path-edit"
        ? { graphic: "line", selection: "graphic" }
        : {}, async (host, file) => {
        const driver = sessionDriver(driverId);
        await driver.prepare?.(host);
        const before = await baseline(host, file);
        const gesture = await driver.begin(host);
        expect(gesture.ownerAtStart).toBeDefined();
        expect(host.document()).not.toBe(before.document);
        await gesture.cancel();
        await expectCancelUnchanged(host, file, before);
      });
    }
  );

  it("lost pointer capture restores the opened document without charging an atom or writing history", async () => {
    await withOpenedFile(platform, {}, async (host, file) => {
      const before = await baseline(host, file);
      const gesture = await sessionDriver("object-drag-molecule").begin(host);
      expect(gesture.captureOwner()).toBeDefined();
      await host.loseCapture(gesture.pointerId);
      await host.flushFrames();
      await expectCancelUnchanged(host, file, before);
    });
  });

  it("Select All during a held rectangle resize is refused, and Escape keeps the opened chemistry and history", async () => {
    await withOpenedFile(platform, { graphic: "rectangle", selection: "graphic" }, async (host, file) => {
      const before = await baseline(host, file);
      const gesture = await beginRectangleResizeWithRefusedSelectAll(host);
      expect(chemistry(host.document(), file).formalCharges[file.oxygenId]).toBe(1);
      await host.key("Escape", { code: "Escape" });
      await host.flushFrames();
      expect(host.captures.owner(gesture.pointerId)).toBeUndefined();
      await expectCancelUnchanged(host, file, before);
      // Once the resize is canceled, Select All runs and selects the whole page without touching the
      // opened chemistry or history.
      await host.command("edit.selectAll");
      expect(host.status()).not.toBe(HELD_GESTURE_UNDO_STATUS);
      expect(host.document().selection.objectIds).toHaveLength(host.document().pages[0]!.objects.length);
      await expectSelectionGestureUnchanged(host, file, before);
    });
  });

  it("release-commit, Undo, Select All, then deselect after Select All is refused during a rectangle resize keeps the opened chemistry and history", async () => {
    await withOpenedFile(platform, { graphic: "rectangle", selection: "graphic" }, async (host, file) => {
      const opened = await baseline(host, file);
      const gesture = await beginRectangleResizeWithRefusedSelectAll(host);
      expect(chemistry(host.document(), file).formalCharges[file.oxygenId]).toBe(1);
      await host.pointerToOwner("pointerup", gesture.end, gesture.pointerId);
      await host.flushFrames();
      expect(host.canUndo()).toBe(true);
      expect(host.dirty()).toBe(true);

      await host.command("edit.undo");
      expect(host.document()).toBe(opened.document);
      const before = await baseline(host, file);
      expect(before.chemistry).toEqual(opened.chemistry);
      // Select All, refused during the hold, runs once the resize is released and undone, and changes only
      // the selection.
      await host.command("edit.selectAll");
      expect(host.status()).not.toBe(HELD_GESTURE_UNDO_STATUS);
      expect(host.document().selection.objectIds).toHaveLength(host.document().pages[0]!.objects.length);
      await expectSelectionGestureUnchanged(host, file, before);
      await pressAndRelease(host, host.page(), { x: 740, y: 570 }, 72, before, file);
      expect(host.document().selection.objectIds).toEqual([]);
      await expectSelectionGestureUnchanged(host, file, before);
    });
  });

  it("label-editor Escape before typing on the older file keeps its charges, canonical SMILES and history", async () => {
    await withOpenedFile(platform, {}, async (host, file) => {
      const before = await baseline(host, file);
      const object = molecule(host.document(), file.moleculeId);
      await host.command("tool.text");
      await host.pointer(host.objectElement(object.id), "pointerdown", object.atoms[0]!, 41);
      const editor = host.container.querySelector<HTMLInputElement>('[data-atom-label-editor="true"]');
      expect(editor).not.toBeNull();
      await host.key("Escape", { code: "Escape" });
      expect(host.container.querySelector('[data-atom-label-editor="true"]')).toBeNull();
      await expectSelectionGestureUnchanged(host, file, before);
    });
  });

  it("label-editor Escape after typing N restores the opened document: oxygen keeps its charge, marks and anchors, and history is unchanged", async () => {
    await withOpenedFile(platform, {}, async (host, file) => {
      const before = await baseline(host, file);
      const object = molecule(host.document(), file.moleculeId);
      await host.command("tool.text");
      await host.pointer(host.objectElement(object.id), "pointerdown", object.atoms[0]!, 42);
      const editor = host.container.querySelector<HTMLInputElement>('[data-atom-label-editor="true"]');
      expect(editor).not.toBeNull();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(editor!, "N");
        editor!.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await host.key("Escape", { code: "Escape" });
      expect(host.container.querySelector('[data-atom-label-editor="true"]')).toBeNull();
      const after = chemistry(host.document(), file);
      expect(after).toEqual(before.chemistry);
      const marks = (document: ChemDraftDocument) =>
        document.pages[0]!.objects.filter(object => object.type === "electron-mark");
      expect(marks(host.document())).toEqual(marks(before.document));
      expect({ canUndo: host.canUndo(), canRedo: host.canRedo(), dirty: host.dirty() }).toEqual({
        canUndo: before.canUndo, canRedo: before.canRedo, dirty: before.dirty
      });
      expect(await host.historyStacks({ past: before.stacks.past.length, future: before.stacks.future.length }))
        .toEqual(before.stacks);
    });
  });

  // Was pinned as a known limit (1.3): pointer A holds a Bond placement (its preview bond is in the present
  // document), the tool switches to Pencil, and pointer B started a stroke whose start document was that
  // preview, so canceling both left the preview's normalized (charged) legacy marks with no Undo entry. Under
  // the one-pointer-gesture rule (owner ruling 2026-12-12, R-HD-03a round 4) pointer B's press is refused while
  // A's placement previews, so the stroke never starts and canceling A restores the opened chemistry.
  it("two-pointer Bond then Pencil: the Pencil press is refused, and pointercancel keeps oxygen neutral", async () => {
    await withOpenedFile(platform, {}, async (host, file) => {
      const before = await baseline(host, file);
      host.separatePresses();
      await host.command("tool.bond");
      await host.pointer(host.page(), "pointerdown", { x: 600, y: 480 }, 81);
      await host.pointerToOwner("pointermove", { x: 640, y: 480 }, 81);
      await host.flushFrames();
      expect(host.document().pages[0]!.objects).toHaveLength(before.document.pages[0]!.objects.length + 1);
      const placing = host.document();
      await host.command("tool.art.pencil");
      await host.pointer(host.page(), "pointerdown", { x: 150, y: 500 }, 82);
      expect(host.status()).toBe("Finish or cancel the current drag first");
      await host.pointerToOwner("pointermove", { x: 200, y: 520 }, 82);
      await host.pointerToOwner("pointermove", { x: 260, y: 540 }, 82);
      await host.flushFrames();
      expect(host.document()).toBe(placing);

      await host.pointerToOwner("pointercancel", { x: 640, y: 480 }, 81);
      await host.flushFrames();
      await host.pointerToOwner("pointercancel", { x: 260, y: 540 }, 82);
      await host.flushFrames();

      const after = chemistry(host.document(), file);
      expect(after.formalCharges).toEqual(before.chemistry.formalCharges);
      expect(after.formalCharges[file.oxygenId] ?? 0).toBe(0);
      expect(after.canonicalSmiles).toBe(before.chemistry.canonicalSmiles);
      expect({ canUndo: host.canUndo(), canRedo: host.canRedo(), dirty: host.dirty() }).toEqual({
        canUndo: before.canUndo, canRedo: before.canRedo, dirty: before.dirty
      });
      expect(await host.historyStacks({ past: before.stacks.past.length, future: before.stacks.future.length }))
        .toEqual(before.stacks);
    });
  });

  it("pressing an unselected molecule keeps oxygen neutral and writes neither history nor a dirty flag", async () => {
    await withOpenedFile(platform, { selection: "none" }, async (host, file) => {
      const before = await baseline(host, file);
      const object = molecule(host.document(), file.moleculeId);
      await pressAndRelease(host, host.objectElement(object.id), object.atoms[0]!, 51, before, file);
      expect(host.document().selection.objectIds).toEqual([object.id]);
      expect(host.document()).not.toBe(before.document);
      await expectSelectionGestureUnchanged(host, file, before);
    });
  });

  it("clicking empty canvas to deselect keeps the opened chemistry and history", async () => {
    await withOpenedFile(platform, {}, async (host, file) => {
      const before = await baseline(host, file);
      await pressAndRelease(host, host.page(), { x: 740, y: 570 }, 52, before, file);
      expect(host.document().selection.objectIds).toEqual([]);
      await expectSelectionGestureUnchanged(host, file, before);
    });
  });

  it.each(["Escape", "pointercancel", "lost capture"] as const)(
    "press-dragging an unselected atom then %s keeps the opened chemistry and history",
    async cancellation => {
      await withOpenedFile(platform, { selection: "none" }, async (host, file) => {
        const before = await baseline(host, file);
        const gesture = await sessionDriver("object-drag-molecule").begin(host);
        expect(gesture.ownerAtStart).toBeDefined();
        if (cancellation === "Escape") {
          await host.key("Escape", { code: "Escape" });
          await host.flushFrames();
        } else if (cancellation === "pointercancel") {
          await gesture.cancel();
        } else {
          await host.loseCapture(gesture.pointerId);
          await host.flushFrames();
        }
        await expectSelectionGestureUnchanged(host, file, before);
      });
    }
  );

  it("part-drag cancellation from an unselected atom keeps the opened chemistry and history", async () => {
    await withOpenedFile(platform, { selection: "none" }, async (host, file) => {
      const before = await baseline(host, file);
      const driver = sessionDriver("part-drag");
      await driver.prepare?.(host);
      await expectSelectionGestureUnchanged(host, file, before);
      const gesture = await driver.begin(host);
      expect(host.document()).not.toBe(before.document);
      await gesture.cancel();
      await expectSelectionGestureUnchanged(host, file, before);
    });
  });

  it("resize cancellation after selecting an unselected molecule keeps the opened chemistry and history", async () => {
    await withOpenedFile(platform, { selection: "none" }, async (host, file) => {
      const before = await baseline(host, file);
      const object = molecule(host.document(), file.moleculeId);
      await pressAndRelease(host, host.objectElement(object.id), object.atoms[0]!, 53, before, file);
      await expectSelectionGestureUnchanged(host, file, before);
      const gesture = await sessionDriver("resize-molecule").begin(host);
      expect(host.document()).not.toBe(before.document);
      await gesture.cancel();
      await expectSelectionGestureUnchanged(host, file, before);
    });
  });

  it("path-edit cancellation after selecting an unselected line keeps the opened chemistry and history", async () => {
    await withOpenedFile(platform, { graphic: "line", selection: "none" }, async (host, file) => {
      const before = await baseline(host, file);
      const object = graphic(host.document());
      await pressAndRelease(host, host.objectElement(object.id),
        { x: object.x + object.width / 2, y: object.y + object.height / 2 }, 54, before, file);
      expect(host.document().selection.objectIds).toEqual([object.id]);
      await expectSelectionGestureUnchanged(host, file, before);
      const gesture = await sessionDriver("path-edit").begin(host);
      expect(host.document()).not.toBe(before.document);
      await gesture.cancel();
      await expectSelectionGestureUnchanged(host, file, before);
    });
  });

  it("an unselected arrow's Shift-hover resize restores the opened marks at page-fit rollback, then commits on keep", async () => {
    await withOpenedFile(platform, { graphic: "arrow", selection: "none", smallPage: true }, async (host, file) => {
      let answer: ((choice: string) => void) | undefined;
      const prompt = vi.fn(() => new Promise<string>(resolve => { answer = resolve; }));
      const restorePrompt = setNativePromptProvider(prompt);
      try {
        const before = await baseline(host, file);
        const object = graphic(host.document());
        await host.pointer(host.objectElement(object.id), "pointermove",
          { x: object.x + 20, y: object.y + object.height / 2 }, 61, { buttons: 0, shiftKey: true });
        const handle = host.container.querySelector<HTMLElement>('[data-object-resize-corner="bottom-right"]');
        expect(handle).not.toBeNull();
        const start = { x: object.x + object.width, y: object.y + object.height };
        const end = { x: start.x + 300, y: start.y + 180 };
        await host.pointer(handle!, "pointerdown", start, 62, { shiftKey: true });
        await host.pointerToOwner("pointermove", end, 62, { shiftKey: true });
        await host.flushFrames();
        await host.pointerToOwner("pointerup", end, 62, { shiftKey: true });
        await host.flushFrames();
        await waitUntil(() => answer !== undefined, "the page-fit question");
        expect(prompt).toHaveBeenCalledOnce();
        await expectSelectionGestureUnchanged(host, file, before);
        const rolledBack = host.document();
        const respond = answer;
        answer = undefined;
        await act(async () => { respond?.("keep"); await Promise.resolve(); });
        await host.flushFrames();
        const afterKeep = host.document();
        const resized = graphic(afterKeep);
        expect(resized.width).toBeGreaterThan(object.width);
        expect(resized.height).toBeGreaterThan(object.height);
        expect(afterKeep.pages[0]!.layout).toEqual(before.document.pages[0]!.layout);
        const afterChemistry = chemistry(afterKeep, file);
        expect(afterChemistry.formalCharges).toEqual({ ...before.chemistry.formalCharges, [file.oxygenId]: 1 });
        expect(afterChemistry.canonicalSmiles).not.toBe(before.chemistry.canonicalSmiles);
        expect({ canUndo: host.canUndo(), canRedo: host.canRedo(), dirty: host.dirty() }).toEqual({
          canUndo: true, canRedo: false, dirty: true
        });
        expect(await host.historyStacks({ past: 1, future: 0 })).toEqual({ past: [rolledBack], future: [] });
      } finally {
        answer?.("keep");
        restorePrompt();
      }
    });
  });

  it("an ordinary edit after a cancel still commits normally on the older file", async () => {
    await withOpenedFile(platform, {}, async (host, file) => {
      const before = await baseline(host, file);
      const gesture = await sessionDriver("object-drag-molecule").begin(host);
      await gesture.cancel();
      await expectCancelUnchanged(host, file, before);

      await commitTextNote(host);
      expect(host.document().pages[0]!.objects.filter(object => object.type === "text" && object.text === "note"))
        .toHaveLength(1);
      expect(host.canUndo()).toBe(true);
      expect(host.dirty()).toBe(true);
      expect(host.status()).not.toMatch(/refused|cannot preserve/i);
    });
  });
});
